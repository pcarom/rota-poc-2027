import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';

import { TeamDoctorsDto } from './dto/team-doctors.dto';
import { TeamShiftConfigDto } from './dto/team-shift-config.dto';
import { TeamNameDto } from './dto/team-name.dto';
import { TeamIdPipe } from './team-id.pipe';
import { TeamsService } from './teams.service';

@Controller('teams')
export class TeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  @Get()
  list() {
    return this.teamsService.list();
  }

  @Post()
  create(@Body() request: TeamNameDto) {
    return this.teamsService.create(request.name);
  }

  @Patch(':teamId')
  rename(@Param('teamId', TeamIdPipe) teamId: number, @Body() request: TeamNameDto) {
    return this.teamsService.rename(teamId, request.name);
  }

  @Put(':teamId/doctors')
  setDoctors(@Param('teamId', TeamIdPipe) teamId: number, @Body() request: TeamDoctorsDto) {
    return this.teamsService.setDoctors(teamId, request.doctors);
  }

  @Put(':teamId/shift-config')
  setShiftConfig(@Param('teamId', TeamIdPipe) teamId: number, @Body() request: TeamShiftConfigDto) {
    return this.teamsService.setShiftConfig(teamId, request);
  }

  @Delete(':teamId')
  @HttpCode(204)
  async delete(@Param('teamId', TeamIdPipe) teamId: number): Promise<void> {
    await this.teamsService.delete(teamId);
  }
}
